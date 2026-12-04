package org.reins.se3353_15_mongodbsample.entity;

import org.springframework.data.annotation.Id;

public class Person {

    @Id
    private String id;

    private String firstName;
    private String lastName;

    public Person(String id, String firstName, String lastName){
        this.id = id;
        this.firstName = firstName;
        this.lastName = lastName;
    }

    public String getFirstName() {
        return firstName;
    }

    public void setFirstName(String firstName) {
        this.firstName = firstName;
    }

    public String getLastName() {
        return lastName;
    }

    public void setLastName(String lastName) {
        this.lastName = lastName;
    }
}
