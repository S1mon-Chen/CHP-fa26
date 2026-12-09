package org.reins.se3353.se3353_15_mysqlmongodb.serviceimpl;

import org.reins.se3353.se3353_15_mysqlmongodb.dao.PersonDao;
import org.reins.se3353.se3353_15_mysqlmongodb.entity.Person;
import org.reins.se3353.se3353_15_mysqlmongodb.service.PersonService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class PersonServiceImpl implements PersonService {

    @Autowired
    private PersonDao personDao;

    @Override
    public Person findPersonById(Integer id){
        return personDao.findOne(id);
    }
}
